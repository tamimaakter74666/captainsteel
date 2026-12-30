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
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Printer,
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

interface ExecutiveViewProps {
  lang: PortalLang;
  rollingShifts: RollingShiftRecord[];
  steelHeats: SteelHeatRecord[];
  selectedDate: string;
  onSelectedDateChange: (date: string) => void;
  onNavigateTab: (tab: 'rolling' | 'steel' | 'compare') => void;
  onOpenRollingShift: (shiftId: number) => void;
  onOpenSheetSync?: () => void;
}

export function ExecutiveView({
  lang,
  rollingShifts,
  steelHeats,
  selectedDate,
  onSelectedDateChange,
  onNavigateTab,
  onOpenRollingShift,
}: ExecutiveViewProps) {
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [mobileSection, setMobileSection] = useState<'summary' | 'chart' | 'steel' | 'rolling'>('summary');
  const [expandedSteelDays, setExpandedSteelDays] = useState<Record<string, boolean>>({});

  const uniqueDates = useMemo(() => {
    const set = new Set<string>();
    rollingShifts.forEach((s) => set.add(s.shiftDate));
    steelHeats.forEach((h) => set.add(h.heatDate));
    return Array.from(set).sort().reverse();
  }, [rollingShifts, steelHeats]);

  const filteredRolling = useMemo(
    () =>
      selectedDate !== 'all'
        ? rollingShifts.filter((s) => s.shiftDate === selectedDate)
        : rollingShifts,
    [rollingShifts, selectedDate],
  );

  const filteredSteel = useMemo(
    () =>
      selectedDate !== 'all'
        ? steelHeats.filter((h) => h.heatDate === selectedDate)
        : steelHeats,
    [steelHeats, selectedDate],
  );

  // Pre-compute metrics once per filter change instead of inline during render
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

  const steelAgg = useMemo(() => aggregateSteelHeats(filteredSteel), [filteredSteel]);
  const rollingAgg = useMemo(() => aggregateRollingShifts(filteredRolling), [filteredRolling]);
  const combinedBurningLossMt = steelAgg.totalLossMt + rollingAgg.totalBurningLossMt;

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
        .filter((r) => selectedDate === 'all' || r.date === selectedDate)
        .map((r) => ({
          date: r.date.slice(5),
          furnaceMt: Number(r.furnaceMt.toFixed(3)),
          rollingMt: Number(r.rollingOutputMt.toFixed(3)),
        })),
    [dailyReconRows, selectedDate],
  );

  const stepDate = (direction: 'prev' | 'next') => {
    if (uniqueDates.length === 0) return;
    if (selectedDate === 'all') {
      onSelectedDateChange(
        direction === 'prev' ? uniqueDates[uniqueDates.length - 1] : uniqueDates[0],
      );
      return;
    }
    const idx = uniqueDates.indexOf(selectedDate);
    if (idx === -1) {
      onSelectedDateChange(uniqueDates[0]);
      return;
    }
    const nextIdx = direction === 'prev' ? idx + 1 : idx - 1;
    if (nextIdx >= 0 && nextIdx < uniqueDates.length) {
      onSelectedDateChange(uniqueDates[nextIdx]);
    }
  };

  const handleCopySummary = async () => {
    const scopeLabel = selectedDate === 'all' ? 'All Dates' : selectedDate;
    const text = [
      `CAPTAIN STEEL — SUMMARY (${scopeLabel})`,
      `Furnace (15T): ${steelAgg.count} heats | ${steelAgg.totalMt.toFixed(3)} MT | Rate: ${steelAgg.avgRateMtPerHr.toFixed(2)} MT/hr | Loss: ${steelAgg.totalLossMt.toFixed(3)} MT | Hot: ${steelAgg.hotPctVsField.toFixed(2)}%`,
      `Rolling (8mm): ${rollingAgg.count} shifts | ${rollingAgg.totalBillets} pcs | Input: ${rollingAgg.totalInputMt.toFixed(4)} MT | Net: ${rollingAgg.totalNetOutputMt.toFixed(4)} MT`,
      `Combined Burning Loss: ${combinedBurningLossMt.toFixed(3)} MT`,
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

  return (
    <div className="bg-white sm:border sm:border-slate-200 sm:rounded-xl overflow-hidden divide-y divide-slate-200">
      {/* Compact single-row header & filter toolbar */}
      <div className="px-3 sm:px-5 py-2.5 sm:py-3.5 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 truncate">
            {t(lang, 'Plant Overview', 'প্ল্যান্ট ওভারভিউ')}
          </h1>
          <p className="text-[11px] text-slate-500 tabular-nums">
            {selectedDate === 'all'
              ? `${uniqueDates.length} ${t(lang, 'dates', 'তারিখ')} · ${steelAgg.count} ${t(lang, 'heats', 'হিট')} · ${rollingAgg.count} ${t(lang, 'shifts', 'শিফট')}`
              : `${selectedDate} · ${steelAgg.count} ${t(lang, 'heats', 'হিট')} · ${rollingAgg.count} ${t(lang, 'shifts', 'শিফট')}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 no-print">
          <div className="inline-flex items-center gap-1 bg-slate-50 border border-slate-300 rounded-md px-1.5 py-0.5">
            <input
              type="date"
              value={selectedDate === 'all' ? '' : selectedDate}
              onChange={(e) => onSelectedDateChange(e.target.value || 'all')}
              aria-label={t(lang, 'Search by date', 'তারিখ দিয়ে খুঁজুন')}
              title={t(lang, 'Search by date', 'তারিখ দিয়ে খুঁজুন')}
              className="bg-transparent text-slate-900 text-xs font-mono font-semibold focus:outline-none py-0.5 cursor-pointer"
            />
            {selectedDate !== 'all' && (
              <button
                type="button"
                onClick={() => onSelectedDateChange('all')}
                className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                title={t(lang, 'Clear date filter', 'তারিখ ফিল্টার মুছুন')}
                aria-label="Clear date filter"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <div className="inline-flex items-center bg-slate-50 border border-slate-300 rounded-md overflow-hidden">
            <button
              type="button"
              onClick={() => stepDate('prev')}
              disabled={
                uniqueDates.length === 0 ||
                selectedDate === uniqueDates[uniqueDates.length - 1]
              }
              title={t(lang, 'Previous date', 'আগের তারিখ')}
              className="px-1.5 py-1 text-slate-600 hover:bg-slate-100 disabled:opacity-30 cursor-pointer border-r border-slate-200"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <select
              value={uniqueDates.includes(selectedDate) ? selectedDate : 'all'}
              onChange={(e) => onSelectedDateChange(e.target.value)}
              aria-label="Filter by date"
              className="bg-transparent text-slate-900 px-2 py-1 text-xs font-semibold focus:outline-none max-w-[125px] sm:max-w-none"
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
              className="px-1.5 py-1 text-slate-600 hover:bg-slate-100 disabled:opacity-30 cursor-pointer border-l border-slate-200"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleCopySummary()}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 transition-colors cursor-pointer whitespace-nowrap"
            title={t(lang, 'Copy Summary', 'সামারি কপি')}
          >
            {copiedSummary ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">
              {copiedSummary ? t(lang, 'Copied', 'কপি হয়েছে') : t(lang, 'Copy', 'কপি')}
            </span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>{t(lang, 'Print', 'প্রিন্ট')}</span>
          </button>
        </div>
      </div>

      {/* Unified Flush 4-Metric Strip (zero stacked card boxes) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-slate-200 bg-slate-50/40 tabular-nums">
        <div className="px-3 sm:px-5 py-2.5 sm:py-3.5">
          <div className="text-[11px] font-medium text-amber-800 truncate">
            {t(lang, 'Furnace (15T)', 'ফার্নেস (১৫ টন)')}
          </div>
          <div className="mt-0.5 font-mono text-lg sm:text-2xl font-bold text-slate-900">
            {steelAgg.totalMt.toFixed(3)}{' '}
            <span className="text-[10px] sm:text-xs font-normal text-slate-500">MT</span>
          </div>
          <div className="text-[10px] sm:text-[11px] text-slate-500 truncate">
            {steelAgg.count} {t(lang, 'heats', 'হিট')} · {steelAgg.avgRateMtPerHr.toFixed(2)}/hr
          </div>
        </div>

        <div className="px-3 sm:px-5 py-2.5 sm:py-3.5">
          <div className="text-[11px] font-medium text-sky-800 truncate">
            {t(lang, 'Rolling (8mm)', 'রোলিং (৮ মিমি)')}
          </div>
          <div className="mt-0.5 font-mono text-lg sm:text-2xl font-bold text-slate-900">
            {rollingAgg.totalNetOutputMt.toFixed(4)}{' '}
            <span className="text-[10px] sm:text-xs font-normal text-slate-500">MT</span>
          </div>
          <div className="text-[10px] sm:text-[11px] text-slate-500 truncate">
            {rollingAgg.totalBillets.toLocaleString()} pc · {rollingAgg.count}{' '}
            {t(lang, 'shifts', 'শিফট')}
          </div>
        </div>

        <div className="px-3 sm:px-5 py-2.5 sm:py-3.5">
          <div className="text-[11px] font-medium text-slate-600 truncate">
            {t(lang, 'Hot Charging', 'হট চার্জিং')}
          </div>
          <div className="mt-0.5 font-mono text-lg sm:text-2xl font-bold text-slate-900">
            {steelAgg.hotPctVsField.toFixed(1)}%
          </div>
          <div className="text-[10px] sm:text-[11px] text-slate-500 truncate">
            {steelAgg.totalHotPcs}/{steelAgg.totalFieldPcs} pc
          </div>
        </div>

        <div className="px-3 sm:px-5 py-2.5 sm:py-3.5">
          <div className="text-[11px] font-medium text-slate-600 truncate">
            {t(lang, 'Burning Loss', 'বার্নিং লস')}
          </div>
          <div className="mt-0.5 font-mono text-lg sm:text-2xl font-bold text-red-700">
            {combinedBurningLossMt.toFixed(3)}{' '}
            <span className="text-[10px] sm:text-xs font-normal text-slate-500">MT</span>
          </div>
          <div className="text-[10px] sm:text-[11px] text-slate-500 truncate">
            {steelAgg.totalLossMt.toFixed(3)} + {rollingAgg.totalBurningLossMt.toFixed(3)} MT
          </div>
        </div>
      </div>

      {/* Mobile-only segmented section switcher (eliminates endless vertical scrolling) */}
      <div className="lg:hidden grid grid-cols-4 bg-slate-100 divide-x divide-slate-200 no-print">
        {(
          [
            ['summary', t(lang, 'Dates', 'তারিখ')],
            ['chart', t(lang, 'Chart', 'চার্ট')],
            ['steel', t(lang, 'Steel', 'স্টিল')],
            ['rolling', t(lang, 'Rolling', 'রোলিং')],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setMobileSection(key)}
            className={`py-2 text-xs font-semibold transition-colors cursor-pointer ${
              mobileSection === key
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Chart + Daily Reconciliation (side-by-side on desktop, tabbed on mobile) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 lg:divide-x divide-slate-200 items-stretch">
        <div
          className={`lg:col-span-6 p-3 sm:p-5 flex-col ${
            mobileSection === 'chart' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <div className="flex items-center justify-between gap-2 mb-2">
            <div>
              <h2 className="text-xs sm:text-sm font-bold text-slate-900">
                {t(lang, 'Daily Output (MT)', 'দৈনিক উৎপাদন (MT)')}
              </h2>
              <p className="text-[11px] text-slate-500">
                {t(lang, 'Furnace vs Rolling net output', 'ফার্নেস বনাম রোলিং নিট')}
              </p>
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
          {compareChartData.length === 0 ? (
            <div className="flex-1 min-h-[200px] flex items-center justify-center text-xs text-slate-500">
              {t(lang, 'No data for this date.', 'কোনো ডেটা নেই।')}
            </div>
          ) : (
            <div className="h-[220px] sm:h-[240px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={compareChartData} margin={{ top: 6, right: 4, left: -18, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis
                    dataKey="date"
                    tick={{ fontSize: 10, fill: '#475569' }}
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
                    name={t(lang, 'Furnace', 'ফার্নেস')}
                    fill="#F59E0B"
                    radius={[3, 3, 0, 0]}
                    maxBarSize={32}
                  />
                  <Bar
                    dataKey="rollingMt"
                    name={t(lang, 'Rolling', 'রোলিং')}
                    fill="#0EA5E9"
                    radius={[3, 3, 0, 0]}
                    maxBarSize={32}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div
          className={`lg:col-span-6 flex-col overflow-hidden ${
            mobileSection === 'summary' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <div className="px-3 sm:px-5 py-2.5 sm:py-3 border-b border-slate-100 flex items-center justify-between gap-2">
            <h2 className="text-xs sm:text-sm font-bold text-slate-900">
              {t(lang, 'Date-by-Date Summary', 'তারিখ অনুযায়ী সারসংক্ষেপ')}
            </h2>
            {selectedDate !== 'all' && (
              <button
                type="button"
                onClick={() => onSelectedDateChange('all')}
                className="text-[11px] font-medium text-slate-600 hover:text-slate-950 underline cursor-pointer whitespace-nowrap"
              >
                {t(lang, 'Reset', 'সব')}
              </button>
            )}
          </div>
          <div className="flex-1">
            <table className="w-full text-xs text-left tabular-nums">
              <thead className="bg-slate-900 text-slate-100">
                <tr>
                  <th className="py-2 px-3 sm:px-4 font-semibold">{t(lang, 'Date', 'তারিখ')}</th>
                  <th className="py-2 px-2 sm:px-3 font-semibold text-right text-amber-200">
                    {t(lang, 'Furn.', 'ফার্নেস')}
                  </th>
                  <th className="py-2 px-2 sm:px-3 font-semibold text-right text-sky-200">
                    {t(lang, 'Roll.', 'রোলিং')}
                  </th>
                  <th className="py-2 px-3 sm:px-4 font-semibold text-right">
                    {t(lang, 'Diff', 'পার্থক্য')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dailyReconRows.map((r) => {
                  const active = selectedDate === r.date;
                  return (
                    <tr
                      key={r.date}
                      onClick={() => onSelectedDateChange(active ? 'all' : r.date)}
                      className={`cursor-pointer transition-colors ${
                        active ? 'bg-slate-900 text-white' : 'hover:bg-slate-50 text-slate-800'
                      }`}
                    >
                      <td className="py-2 px-3 sm:px-4 font-mono font-semibold whitespace-nowrap">
                        <span className="hidden sm:inline">{r.date}</span>
                        <span className="sm:hidden">{r.date.slice(5)}</span>
                      </td>
                      <td
                        className={`py-2 px-2 sm:px-3 text-right font-mono ${
                          active ? 'text-amber-300' : 'text-amber-900 font-medium'
                        }`}
                      >
                        {r.heatCount > 0 ? r.furnaceMt.toFixed(3) : '—'}
                      </td>
                      <td
                        className={`py-2 px-2 sm:px-3 text-right font-mono ${
                          active ? 'text-sky-300' : 'text-sky-900 font-medium'
                        }`}
                      >
                        {r.shiftCount > 0 ? r.rollingOutputMt.toFixed(4) : '—'}
                      </td>
                      <td
                        className={`py-2 px-3 sm:px-4 text-right font-mono font-semibold ${
                          active
                            ? 'text-emerald-300'
                            : r.varianceMt >= 0
                              ? 'text-emerald-700'
                              : 'text-amber-700'
                        }`}
                      >
                        {r.varianceMt >= 0 ? '+' : ''}
                        {r.varianceMt.toFixed(3)}
                      </td>
                    </tr>
                  );
                })}
                {dailyReconRows.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-slate-500">
                      {t(lang, 'No records yet.', 'কোনো রেকর্ড নেই।')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Dual Clean Mill Tables (side-by-side on desktop, tabbed on mobile) */}
      <div className="grid grid-cols-1 xl:grid-cols-2 xl:divide-x divide-slate-200">
        {/* Steel Furnace Table */}
        <div
          className={`overflow-hidden ${
            mobileSection === 'steel' ? 'block' : 'hidden lg:block'
          }`}
        >
          <div className="px-3 sm:px-5 py-2.5 sm:py-3 border-b border-slate-100 flex items-center justify-between gap-2">
            <h2 className="text-xs sm:text-sm font-bold text-slate-900">
              {t(lang, 'Steel Mill Heats', 'স্টিল মিল হিটসমূহ')}
              <span className="ml-1.5 text-[11px] font-normal text-slate-500 tabular-nums">
                ({steelAgg.count})
              </span>
            </h2>
            <div className="flex items-center gap-2 no-print">
              {filteredSteel.length > 0 && (
                <button
                  type="button"
                  onClick={() => exportSteelHeatsCsv(filteredSteel)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>CSV</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onNavigateTab('steel')}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 hover:underline cursor-pointer whitespace-nowrap"
              >
                <span>{t(lang, 'All', 'সব')}</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </div>
          <div className="divide-y divide-slate-200">
            {steelDayGroups.map((dayGroup, idx) => {
              const isOpen =
                dayGroup.date in expandedSteelDays
                  ? expandedSteelDays[dayGroup.date]
                  : selectedDate !== 'all' || idx === 0;
              return (
                <div key={dayGroup.date}>
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedSteelDays((prev) => ({ ...prev, [dayGroup.date]: !isOpen }))
                    }
                    className="w-full px-3 sm:px-4 py-2 bg-slate-50/80 hover:bg-slate-100/80 flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors"
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      {isOpen ? (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      )}
                      <span className="font-mono font-bold text-slate-900">{dayGroup.date}</span>
                      {dayGroup.dayBn && (
                        <span className="hidden sm:inline text-slate-500">· {dayGroup.dayBn}</span>
                      )}
                      <span className="text-[11px] text-amber-800 font-semibold tabular-nums">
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
                      <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                        <tr>
                          <th className="py-1.5 px-3 sm:px-4 font-medium">{t(lang, 'Heat', 'হিট')}</th>
                          <th className="py-1.5 px-2 sm:px-3 font-medium">{t(lang, 'Shift', 'শিফট')}</th>
                          <th className="py-1.5 px-2 sm:px-3 font-medium text-right">MT</th>
                          <th className="py-1.5 px-2 sm:px-3 font-medium text-right">{t(lang, 'Hot %', 'হট %')}</th>
                          <th className="py-1.5 px-3 sm:px-4 font-medium text-right">MT/hr</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {dayGroup.rows.map(({ heat: h, metrics: m }) => (
                          <tr
                            key={h.id}
                            onClick={() => onNavigateTab('steel')}
                            className="hover:bg-amber-50/40 cursor-pointer transition-colors"
                          >
                            <td className="py-2 px-3 sm:px-4 whitespace-nowrap">
                              <span className="font-mono font-semibold text-slate-900">#{h.heatNumber}</span>
                              <span className="ml-1.5 text-[10px] font-mono text-slate-500">
                                {h.startTime}–{h.endTime}
                              </span>
                            </td>
                            <td className="py-2 px-2 sm:px-3 text-slate-600 whitespace-nowrap">
                              {getShiftLabel(h.shiftName, lang)}
                            </td>
                            <td className="py-2 px-2 sm:px-3 text-right font-mono font-semibold text-slate-900">
                              {m.totalMt.toFixed(3)}
                            </td>
                            <td className="py-2 px-2 sm:px-3 text-right font-mono text-amber-800">
                              {m.hotPctVsField.toFixed(1)}%
                            </td>
                            <td className="py-2 px-3 sm:px-4 text-right font-mono text-slate-700">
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
              <div className="py-6 text-center text-xs text-slate-500">
                {t(lang, 'No furnace heats for this filter.', 'কোনো ফার্নেস হিট নেই।')}
              </div>
            )}
          </div>
        </div>

        {/* Rolling Mill Table */}
        <div
          className={`overflow-hidden border-t xl:border-t-0 border-slate-200 ${
            mobileSection === 'rolling' ? 'block' : 'hidden lg:block'
          }`}
        >
          <div className="px-3 sm:px-5 py-2.5 sm:py-3 border-b border-slate-100 flex items-center justify-between gap-2">
            <h2 className="text-xs sm:text-sm font-bold text-slate-900">
              {t(lang, 'Rolling Mill Shifts', 'রোলিং মিল শিফটসমূহ')}
              <span className="ml-1.5 text-[11px] font-normal text-slate-500 tabular-nums">
                ({rollingAgg.count})
              </span>
            </h2>
            <div className="flex items-center gap-2 no-print">
              {latestRolling && (
                <button
                  type="button"
                  onClick={() => exportRollingShiftCsv(latestRolling.shift)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>CSV</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onNavigateTab('rolling')}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-800 hover:underline cursor-pointer whitespace-nowrap"
              >
                <span>{t(lang, 'All', 'সব')}</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </div>
          <table className="w-full text-xs text-left tabular-nums">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="py-2 px-3 sm:px-4 font-medium">{t(lang, 'Size / Date', 'সাইজ / তারিখ')}</th>
                <th className="py-2 px-2 sm:px-3 font-medium text-right">{t(lang, 'Pcs', 'পিস')}</th>
                <th className="py-2 px-2 sm:px-3 font-medium text-right">{t(lang, 'Loss %', 'লস %')}</th>
                <th className="py-2 px-3 sm:px-4 font-medium text-right">{t(lang, 'Net MT', 'নিট MT')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rollingRows.map(({ shift: s, summary: rs }) => (
                <tr
                  key={s.id}
                  onClick={() => onOpenRollingShift(s.id)}
                  className="hover:bg-sky-50/40 cursor-pointer transition-colors"
                >
                  <td className="py-2 px-3 sm:px-4 whitespace-nowrap">
                    <span className="font-semibold text-slate-900">{s.productSize}</span>
                    <span className="mx-1 text-slate-300">·</span>
                    <span className="font-mono text-slate-500">
                      <span className="hidden sm:inline">{s.shiftDate}</span>
                      <span className="sm:hidden">{s.shiftDate.slice(5)}</span>
                    </span>
                  </td>
                  <td className="py-2 px-2 sm:px-3 text-right font-mono text-slate-800">
                    {rs.totalPcs.toLocaleString()}
                  </td>
                  <td className="py-2 px-2 sm:px-3 text-right font-mono text-slate-600">
                    {rs.effectiveBurningLossPct.toFixed(2)}%
                  </td>
                  <td className="py-2 px-3 sm:px-4 text-right font-mono font-semibold text-emerald-700">
                    {rs.totalNetOutputMt.toFixed(4)}
                  </td>
                </tr>
              ))}
              {rollingRows.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-slate-500">
                    {t(lang, 'No rolling shifts for this filter.', 'কোনো রোলিং শিফট নেই।')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Collapsible Latest Verification Note (desktop only or compact strip) */}
      {(latestSteel || latestRolling) && (
        <details className="hidden sm:block group no-print">
          <summary className="px-5 py-2.5 text-xs font-semibold text-slate-700 cursor-pointer list-none select-none flex items-center justify-between hover:bg-slate-50">
            <span>{t(lang, 'Latest Shift & Heat Verification Note', 'সর্বশেষ হিট ও শিফট নোট')}</span>
            <span className="text-slate-400 font-normal group-open:hidden">
              {t(lang, 'Expand', 'দেখুন')}
            </span>
          </summary>
          <div className="px-5 pb-3.5 pt-2 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-slate-600 tabular-nums">
            {latestSteel && (
              <div>
                <div className="font-semibold text-slate-900">
                  {t(lang, `Steel Heat #${latestSteel.heat.heatNumber}`, `স্টিল হিট #${latestSteel.heat.heatNumber}`)}{' '}
                  ({latestSteel.heat.heatDate})
                </div>
                <p className="mt-1">
                  {formatTonKg(latestSteel.heat.totalWeightKg, lang)} ·{' '}
                  {latestSteel.metrics.avgWeightPerPcKg.toFixed(2)} kg/pc ·{' '}
                  {t(lang, 'Loss', 'লস')} {latestSteel.metrics.burningLossKg.toFixed(2)} kg ·{' '}
                  {t(lang, 'Net', 'নিট')} {latestSteel.metrics.netWeightMt.toFixed(3)} MT
                </p>
              </div>
            )}
            {latestRolling && (
              <div>
                <div className="font-semibold text-slate-900">
                  {latestRolling.shift.productSize} · {latestRolling.shift.shiftDate}
                </div>
                <p className="mt-1">
                  {latestRolling.summary.totalPcs} pc ({latestRolling.summary.hotChargingPcs} Hot,{' '}
                  {latestRolling.summary.reheatPcs} Reheat) ·{' '}
                  {t(lang, 'Loss', 'লস')} {latestRolling.summary.effectiveBurningLossPct.toFixed(2)}% ·{' '}
                  {t(lang, 'Net', 'নিট')} {latestRolling.summary.totalNetOutputMt.toFixed(4)} MT
                </p>
              </div>
            )}
          </div>
        </details>
      )}
    </div>
  );
}
