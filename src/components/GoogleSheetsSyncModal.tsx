import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Link2,
  Loader2,
  RefreshCw,
  SearchCheck,
  Sheet,
  X,
} from 'lucide-react';
import type { PortalLang } from '../types/portal.ts';
import { t } from '../lib/i18n.ts';
import {
  authFetch,
  clearWorkspaceAccessToken,
  connectGoogleSheets,
  getWorkspaceAccessToken,
  readApiJson,
} from '../lib/firebase.ts';
import {
  extractSpreadsheetId,
  fetchSheetValues,
  fetchSpreadsheetMeta,
  fetchTabsSampleValues,
  inferTabRole,
  loadSavedSheetsConfig,
  saveSheetsConfig,
  SheetsApiError,
  type SheetTabRole,
  type SpreadsheetMeta,
} from '../lib/googleSheets.ts';
import {
  isRollingSummaryLogMatrix,
  parseRollingShiftMatrix,
  parseRollingSummaryLogMatrix,
  parseSteelHeatsMatrix,
  type ParsedRollingShiftPayload,
  type ParsedSteelHeatRow,
} from '../lib/csvImport.ts';

interface GoogleSheetsSyncModalProps {
  open: boolean;
  onClose: () => void;
  lang: PortalLang;
  canEditRolling: boolean;
  canEditSteel: boolean;
  onSynced: () => Promise<void>;
}

interface TabAnalysisInfo {
  detectedRole: SheetTabRole;
  summary: string;
  sampleRows: number;
  headerHint: string;
}

interface TabPreviewItem {
  title: string;
  role: 'steel' | 'rolling';
  steelRows: ParsedSteelHeatRow[];
  rollingShifts: ParsedRollingShiftPayload[];
  warnings: string[];
  dates: string[];
  error: string | null;
}

function analyzeTabMatrix(title: string, matrix: string[][]): TabAnalysisInfo {
  const nonEmptyRows = matrix.filter((row) => row.some((c) => c.trim().length > 0));
  if (nonEmptyRows.length === 0) {
    return {
      detectedRole: 'ignore',
      summary: 'Empty tab',
      sampleRows: 0,
      headerHint: '',
    };
  }

  const fullText = nonEmptyRows.map((r) => r.join(' ')).join(' ').toLowerCase();
  const hasSteelHeader = nonEmptyRows.some((r) => {
    const line = r.join(' ').toLowerCase();
    const hasDate = line.includes('date') || line.includes('তারিখ');
    const hasHeat = line.includes('heat') || line.includes('হিট');
    return hasDate && hasHeat;
  });
  const hasRollingMarker =
    (fullText.includes('time slot') && fullText.includes('counter reading')) ||
    (fullText.includes('shift date') && fullText.includes('billet'));

  const firstRowHint = nonEmptyRows[0]
    .filter(Boolean)
    .slice(0, 4)
    .join(' · ')
    .slice(0, 80);

  if (isRollingSummaryLogMatrix(matrix)) {
    try {
      const parsed = parseRollingSummaryLogMatrix(matrix, 'Preview');
      const dates = Array.from(new Set(parsed.shifts.map((s) => s.shiftDate))).sort();
      return {
        detectedRole: 'rolling',
        summary: `Rolling Summary Log · ${parsed.shifts.length} clean shift(s) (${dates[0] ?? ''}–${dates[dates.length - 1] ?? ''})${parsed.skippedCount > 0 ? ` · ${parsed.skippedCount} skipped` : ''}`,
        sampleRows: nonEmptyRows.length,
        headerHint: firstRowHint,
      };
    } catch {
      return {
        detectedRole: 'rolling',
        summary: 'Rolling Summary Log headers detected',
        sampleRows: nonEmptyRows.length,
        headerHint: firstRowHint,
      };
    }
  }

  if (hasRollingMarker) {
    try {
      const shift = parseRollingShiftMatrix(matrix, 'Preview');
      return {
        detectedRole: 'rolling',
        summary: `Rolling shift · ${shift.shiftDate} · ${shift.productSize}`,
        sampleRows: nonEmptyRows.length,
        headerHint: firstRowHint,
      };
    } catch {
      return {
        detectedRole: 'rolling',
        summary: 'Rolling format detected',
        sampleRows: nonEmptyRows.length,
        headerHint: firstRowHint,
      };
    }
  }

  if (hasSteelHeader) {
    try {
      const heats = parseSteelHeatsMatrix(matrix, 'Preview');
      const dates = Array.from(new Set(heats.map((h) => h.heatDate))).sort();
      return {
        detectedRole: 'steel',
        summary: `Steel furnace · ${heats.length}+ heat row(s) (${dates.slice(0, 2).join(', ')})`,
        sampleRows: nonEmptyRows.length,
        headerHint: firstRowHint,
      };
    } catch {
      return {
        detectedRole: 'steel',
        summary: 'Furnace headers detected',
        sampleRows: nonEmptyRows.length,
        headerHint: firstRowHint,
      };
    }
  }

  const nameGuess = inferTabRole(title);
  if (nameGuess !== 'ignore') {
    return {
      detectedRole: nameGuess,
      summary: `Matched by tab name (${nonEmptyRows.length} rows sampled)`,
      sampleRows: nonEmptyRows.length,
      headerHint: firstRowHint,
    };
  }

  return {
    detectedRole: 'ignore',
    summary: `Unrecognized / summary (${nonEmptyRows.length} rows sampled)`,
    sampleRows: nonEmptyRows.length,
    headerHint: firstRowHint,
  };
}

export function GoogleSheetsSyncModal({
  open,
  onClose,
  lang,
  canEditRolling,
  canEditSteel,
  onSynced,
}: GoogleSheetsSyncModalProps) {
  const [accessToken, setAccessToken] = useState<string | null>(() => getWorkspaceAccessToken());
  const [connecting, setConnecting] = useState(false);

  const [sheetUrl, setSheetUrl] = useState('');
  const [meta, setMeta] = useState<SpreadsheetMeta | null>(null);
  const [tabRoles, setTabRoles] = useState<Record<string, SheetTabRole>>({});
  const [tabAnalysis, setTabAnalysis] = useState<Record<string, TabAnalysisInfo>>({});
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const [loadingMeta, setLoadingMeta] = useState(false);
  const [analyzingTabs, setAnalyzingTabs] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const [previews, setPreviews] = useState<TabPreviewItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [syncResult, setSyncResult] = useState<{
    steelInserted: number;
    steelSkipped: number;
    rollingInserted: number;
    rollingSkipped: number;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    setAccessToken(getWorkspaceAccessToken());
    const saved = loadSavedSheetsConfig();
    if (saved) {
      setSheetUrl((prev) => prev || saved.spreadsheetUrl);
      if (saved.lastSyncedAt) setLastSyncedAt(saved.lastSyncedAt);
    }
    setError(null);
    setSyncResult(null);
  }, [open]);

  const selectedTabs = useMemo(() => {
    if (!meta) return [];
    return meta.tabs
      .map((tab) => ({ ...tab, role: tabRoles[tab.title] ?? 'ignore' }))
      .filter((tab) => {
        if (tab.role === 'steel') return canEditSteel;
        if (tab.role === 'rolling') return canEditRolling;
        return false;
      });
  }, [meta, tabRoles, canEditRolling, canEditSteel]);

  const analysisCounts = useMemo(() => {
    const vals = Object.values(tabAnalysis);
    if (vals.length === 0) return null;
    return {
      steel: vals.filter((v) => v.detectedRole === 'steel').length,
      rolling: vals.filter((v) => v.detectedRole === 'rolling').length,
      other: vals.filter((v) => v.detectedRole === 'ignore').length,
    };
  }, [tabAnalysis]);

  const readySteelRows = useMemo(
    () => (previews ?? []).flatMap((p) => (p.role === 'steel' && !p.error ? p.steelRows : [])),
    [previews],
  );

  const readyRollingShifts = useMemo(
    () => (previews ?? []).flatMap((p) => (p.role === 'rolling' && !p.error ? p.rollingShifts : [])),
    [previews],
  );

  if (!open) return null;

  const handleConnect = async () => {
    setConnecting(true);
    setError(null);
    try {
      const token = await connectGoogleSheets();
      setAccessToken(token);
      if (sheetUrl.trim()) {
        const id = extractSpreadsheetId(sheetUrl);
        if (id) {
          await loadAndAnalyzeWithToken(id, token);
        }
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : t(lang, 'Could not connect to Google Sheets.', 'Google Sheets-এ সংযোগ করা যায়নি।');
      setError(msg);
    } finally {
      setConnecting(false);
    }
  };

  const runContentAnalysis = async (fetched: SpreadsheetMeta, token: string) => {
    setAnalyzingTabs(true);
    try {
      const titles = fetched.tabs.map((tab) => tab.title);
      const samples = await fetchTabsSampleValues(fetched.spreadsheetId, titles, token, 'A1:Z40');
      const analysisMap: Record<string, TabAnalysisInfo> = {};
      const nextRoles: Record<string, SheetTabRole> = {};

      for (const tab of fetched.tabs) {
        const info = analyzeTabMatrix(tab.title, samples[tab.title] ?? []);
        analysisMap[tab.title] = info;
        let role: SheetTabRole = info.detectedRole;
        if (role === 'steel' && !canEditSteel) role = 'ignore';
        if (role === 'rolling' && !canEditRolling) role = 'ignore';
        nextRoles[tab.title] = role;
      }

      setTabAnalysis(analysisMap);
      setTabRoles(nextRoles);
      saveSheetsConfig({
        spreadsheetUrl:
          sheetUrl.trim() || `https://docs.google.com/spreadsheets/d/${fetched.spreadsheetId}`,
        spreadsheetId: fetched.spreadsheetId,
        title: fetched.title,
        tabRoles: nextRoles,
        lastSyncedAt: lastSyncedAt ?? undefined,
      });
    } catch (err) {
      if (err instanceof SheetsApiError && err.status === 401) {
        clearWorkspaceAccessToken();
        setAccessToken(null);
      }
      setError(
        err instanceof Error
          ? err.message
          : t(lang, 'Failed to analyze spreadsheet tabs.', 'শিটের ট্যাবগুলো বিশ্লেষণ করা যায়নি।'),
      );
    } finally {
      setAnalyzingTabs(false);
    }
  };

  const loadAndAnalyzeWithToken = async (spreadsheetId: string, token: string) => {
    setLoadingMeta(true);
    setError(null);
    setPreviews(null);
    setSyncResult(null);
    setTabAnalysis({});
    try {
      const fetched = await fetchSpreadsheetMeta(spreadsheetId, token);
      const initialRoles: Record<string, SheetTabRole> = {};
      for (const tab of fetched.tabs) {
        let role: SheetTabRole = inferTabRole(tab.title);
        if (role === 'steel' && !canEditSteel) role = 'ignore';
        if (role === 'rolling' && !canEditRolling) role = 'ignore';
        initialRoles[tab.title] = role;
      }
      setMeta(fetched);
      setTabRoles(initialRoles);
      setLoadingMeta(false);

      await runContentAnalysis(fetched, token);
    } catch (err) {
      setLoadingMeta(false);
      if (err instanceof SheetsApiError && err.status === 401) {
        clearWorkspaceAccessToken();
        setAccessToken(null);
      }
      setMeta(null);
      setError(
        err instanceof Error
          ? err.message
          : t(lang, 'Failed to read spreadsheet tabs.', 'শিটের ট্যাব তালিকা আনা যায়নি।'),
      );
    }
  };

  const handleLoadTabs = async () => {
    const id = extractSpreadsheetId(sheetUrl);
    if (!id) {
      setError(
        t(
          lang,
          'Please paste a valid Google Sheets URL or Spreadsheet ID.',
          'সঠিক Google Sheets লিংক অথবা Spreadsheet ID দিন।',
        ),
      );
      return;
    }
    if (!accessToken) {
      setError(
        t(
          lang,
          'Please connect your Google account to read this spreadsheet.',
          'এই শিটটি পড়তে প্রথমে আপনার Google অ্যাকাউন্ট সংযুক্ত করুন।',
        ),
      );
      return;
    }
    await loadAndAnalyzeWithToken(id, accessToken);
  };

  const handleReanalyze = async () => {
    if (!meta || !accessToken) return;
    setError(null);
    setPreviews(null);
    setSyncResult(null);
    await runContentAnalysis(meta, accessToken);
  };

  const updateTabRole = (tabTitle: string, role: SheetTabRole) => {
    setTabRoles((prev) => {
      const next = { ...prev, [tabTitle]: role };
      if (meta) {
        saveSheetsConfig({
          spreadsheetUrl: sheetUrl.trim(),
          spreadsheetId: meta.spreadsheetId,
          title: meta.title,
          tabRoles: next,
          lastSyncedAt: lastSyncedAt ?? undefined,
        });
      }
      return next;
    });
    setPreviews(null);
    setSyncResult(null);
  };

  const handlePreviewSelected = async () => {
    if (!meta || !accessToken || selectedTabs.length === 0) return;
    setLoadingPreview(true);
    setError(null);
    setSyncResult(null);
    const items: TabPreviewItem[] = [];

    try {
      for (const tab of selectedTabs) {
        try {
          const matrix = await fetchSheetValues(meta.spreadsheetId, tab.title, accessToken);
          if (matrix.length === 0) {
            items.push({
              title: tab.title,
              role: tab.role as 'steel' | 'rolling',
              steelRows: [],
              rollingShifts: [],
              warnings: [],
              dates: [],
              error: t(lang, 'This tab is empty.', 'এই ট্যাবে কোনো ডেটা নেই।'),
            });
            continue;
          }

          if (tab.role === 'steel') {
            const rows = parseSteelHeatsMatrix(
              matrix,
              `Synced from Google Sheet (${tab.title})`,
            );
            const dates = Array.from(new Set(rows.map((r) => r.heatDate))).sort();
            items.push({
              title: tab.title,
              role: 'steel',
              steelRows: rows,
              rollingShifts: [],
              warnings: [],
              dates,
              error: null,
            });
          } else if (isRollingSummaryLogMatrix(matrix)) {
            const summaryResult = parseRollingSummaryLogMatrix(
              matrix,
              `Synced from Google Sheet (${tab.title})`,
            );
            const dates = Array.from(new Set(summaryResult.shifts.map((s) => s.shiftDate))).sort();
            items.push({
              title: tab.title,
              role: 'rolling',
              steelRows: [],
              rollingShifts: summaryResult.shifts,
              warnings: summaryResult.warnings,
              dates,
              error: null,
            });
          } else {
            const shift = parseRollingShiftMatrix(
              matrix,
              `Synced from Google Sheet (${tab.title})`,
            );
            items.push({
              title: tab.title,
              role: 'rolling',
              steelRows: [],
              rollingShifts: [shift],
              warnings: [],
              dates: [shift.shiftDate],
              error: null,
            });
          }
        } catch (err) {
          if (err instanceof SheetsApiError && err.status === 401) {
            clearWorkspaceAccessToken();
            setAccessToken(null);
            throw err;
          }
          items.push({
            title: tab.title,
            role: tab.role as 'steel' | 'rolling',
            steelRows: [],
            rollingShifts: [],
            warnings: [],
            dates: [],
            error: err instanceof Error ? err.message : 'Unable to parse tab.',
          });
        }
      }
      setPreviews(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to preview selected tabs.');
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleSyncToDb = async () => {
    if (readySteelRows.length === 0 && readyRollingShifts.length === 0) return;
    setSyncing(true);
    setError(null);
    let steelInserted = 0;
    let steelSkipped = 0;
    let rollingInserted = 0;
    let rollingSkipped = 0;

    try {
      if (readySteelRows.length > 0 && canEditSteel) {
        const res = await authFetch('/api/steel/heats/import', {
          method: 'POST',
          body: JSON.stringify({ heats: readySteelRows }),
        });
        const data = await readApiJson(res);
        if (!res.ok) throw new Error(data.error || 'Failed to sync Steel Mills heats.');
        steelInserted = data.insertedCount ?? 0;
        steelSkipped = data.skippedCount ?? 0;
      }

      if (readyRollingShifts.length > 0 && canEditRolling) {
        const res = await authFetch('/api/rolling/shifts/import', {
          method: 'POST',
          body: JSON.stringify({ shifts: readyRollingShifts }),
        });
        const data = await readApiJson(res);
        if (!res.ok) throw new Error(data.error || 'Failed to sync Rolling Mills shifts.');
        rollingInserted = data.insertedCount ?? 0;
        rollingSkipped = data.skippedCount ?? 0;
      }

      const syncedIso = new Date().toISOString();
      setLastSyncedAt(syncedIso);
      if (meta) {
        saveSheetsConfig({
          spreadsheetUrl: sheetUrl.trim(),
          spreadsheetId: meta.spreadsheetId,
          title: meta.title,
          tabRoles,
          lastSyncedAt: syncedIso,
        });
      }

      setSyncResult({
        steelInserted,
        steelSkipped,
        rollingInserted,
        rollingSkipped,
      });
      await onSynced();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t(lang, 'Database sync failed.', 'ডেটাবেসে সিঙ্ক করা যায়নি।'),
      );
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 no-print">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Sheet className="w-5 h-5 text-emerald-700 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 truncate">
                {t(lang, 'Google Sheets Analyzer & Sync', 'Google Sheets বিশ্লেষণ ও সিঙ্ক')}
              </h2>
              <p className="text-xs text-slate-500 truncate">
                {t(
                  lang,
                  'Automatically inspect every tab inside your spreadsheet and sync Rolling & Steel data.',
                  'আপনার শিটের ভেতরের প্রতিটি ট্যাব স্বয়ংক্রিয়ভাবে পরীক্ষা করে Rolling ও Steel ডেটা সিঙ্ক করুন।',
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {/* Step 1: Google Connection Status */}
          <div className="p-4 border border-slate-200 rounded-lg bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-slate-700">
              <div className="font-semibold text-slate-900">
                {accessToken
                  ? t(lang, 'Google Sheets Connected', 'Google Sheets সংযুক্ত আছে')
                  : t(
                      lang,
                      'Connect your Google account for Sheets access',
                      'শিট পড়তে Google অ্যাকাউন্ট সংযুক্ত করুন',
                    )}
              </div>
              <div className="mt-0.5 text-slate-500">
                {accessToken
                  ? t(
                      lang,
                      'Read-only access active. Paste a link to scan and classify every tab inside.',
                      'রিড-অনলি অ্যাক্সেস চালু আছে। লিংক পেস্ট করলে ভেতরের সব ট্যাব বিশ্লেষণ করা হবে।',
                    )
                  : t(
                      lang,
                      'Permission is requested only to read the spreadsheets you link.',
                      'শুধুমাত্র আপনার দেওয়া লিংকের শিট পড়ার অনুমতি নেওয়া হবে।',
                    )}
              </div>
            </div>
            {!accessToken ? (
              <button
                type="button"
                onClick={() => void handleConnect()}
                disabled={connecting}
                className="inline-flex items-center justify-center gap-2.5 px-4 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-md shadow-xs transition-colors shrink-0 cursor-pointer disabled:opacity-60"
              >
                <svg className="w-4 h-4" viewBox="0 0 48 48" aria-hidden="true">
                  <path
                    fill="#EA4335"
                    d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                  />
                  <path
                    fill="#34A853"
                    d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                  />
                </svg>
                <span>
                  {connecting
                    ? t(lang, 'Connecting...', 'সংযুক্ত হচ্ছে...')
                    : t(lang, 'Connect Google Sheets', 'Google Sheets সংযুক্ত করুন')}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleConnect()}
                disabled={connecting}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md shrink-0 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${connecting ? 'animate-spin' : ''}`} />
                <span>{t(lang, 'Reconnect', 'পুনরায় সংযুক্ত')}</span>
              </button>
            )}
          </div>

          {/* Step 2: Spreadsheet URL / ID */}
          <div className="space-y-2">
            <label
              htmlFor="gsheet-url-input"
              className="block text-xs font-semibold text-slate-800"
            >
              {t(lang, 'Google Sheet URL or Spreadsheet ID', 'Google Sheet লিংক অথবা Spreadsheet ID')}
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Link2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="gsheet-url-input"
                  type="text"
                  value={sheetUrl}
                  onChange={(e) => setSheetUrl(e.target.value)}
                  placeholder="https://docs.google.com/spreadsheets/d/..."
                  className="w-full pl-9 pr-3 py-2 text-xs text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
              </div>
              <button
                type="button"
                onClick={() => void handleLoadTabs()}
                disabled={loadingMeta || analyzingTabs || !sheetUrl.trim()}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg cursor-pointer shrink-0"
              >
                {(loadingMeta || analyzingTabs) ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <SearchCheck className="w-3.5 h-3.5" />
                )}
                <span>
                  {analyzingTabs
                    ? t(lang, 'Analyzing Tabs...', 'বিশ্লেষণ হচ্ছে...')
                    : t(lang, 'Analyze All Tabs', 'সব ট্যাব বিশ্লেষণ করুন')}
                </span>
              </button>
            </div>
            {lastSyncedAt && (
              <p className="text-[11px] text-slate-500 tabular-nums">
                {t(lang, 'Last synced:', 'সর্বশেষ সিঙ্ক:')}{' '}
                {new Date(lastSyncedAt).toLocaleString()}
              </p>
            )}
          </div>

          {error && (
            <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg flex items-start gap-2.5 text-xs text-red-700">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {syncResult && (
            <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg flex items-start gap-2.5 text-xs text-emerald-900">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-semibold">
                  {t(lang, 'Google Sheets sync completed', 'Google Sheets সিঙ্ক সম্পন্ন হয়েছে')}
                </div>
                <div className="tabular-nums text-emerald-800">
                  {t(lang, 'Steel Mills:', 'স্টিল মিল:')} {syncResult.steelInserted}{' '}
                  {t(lang, 'added', 'টি নতুন')}, {syncResult.steelSkipped}{' '}
                  {t(lang, 'skipped (already existed)', 'টি আগেই ছিল')}
                  {' · '}
                  {t(lang, 'Rolling Mills:', 'রোলিং মিল:')} {syncResult.rollingInserted}{' '}
                  {t(lang, 'added', 'টি নতুন')}, {syncResult.rollingSkipped}{' '}
                  {t(lang, 'skipped', 'টি আগেই ছিল')}
                </div>
              </div>
            </div>
          )}

          {/* Step 3: Workbook Analysis Summary + Tab Selection */}
          {meta && (
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 truncate">{meta.title}</div>
                  <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                    {meta.tabs.length} {t(lang, 'tabs found', 'টি ট্যাব পাওয়া গেছে')}
                    {analysisCounts && (
                      <>
                        {' · '}
                        {analysisCounts.steel} {t(lang, 'Steel', 'স্টিল')}
                        {' · '}
                        {analysisCounts.rolling} {t(lang, 'Rolling', 'রোলিং')}
                        {' · '}
                        {analysisCounts.other} {t(lang, 'other/summary', 'অন্যান্য')}
                      </>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleReanalyze()}
                    disabled={analyzingTabs}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-700 hover:text-slate-900 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${analyzingTabs ? 'animate-spin' : ''}`} />
                    <span>{t(lang, 'Re-analyze', 'পুনরায় বিশ্লেষণ')}</span>
                  </button>
                  <a
                    href={`https://docs.google.com/spreadsheets/d/${meta.spreadsheetId}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900"
                  >
                    <span>{t(lang, 'Open Sheet', 'শিট খুলুন')}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>

              <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                {meta.tabs.map((tab) => {
                  const role = tabRoles[tab.title] ?? 'ignore';
                  const info = tabAnalysis[tab.title];
                  return (
                    <div
                      key={tab.sheetId}
                      className="px-4 py-2.5 flex items-start sm:items-center justify-between gap-4 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-semibold text-slate-900 truncate">{tab.title}</span>
                          <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                            {tab.rowCount}×{tab.columnCount}
                          </span>
                        </div>
                        {info ? (
                          <div className="text-[11px] text-slate-600 mt-0.5 truncate">
                            {info.summary}
                            {info.headerHint ? ` — ${info.headerHint}` : ''}
                          </div>
                        ) : analyzingTabs ? (
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            {t(lang, 'Inspecting headers...', 'হেডার পরীক্ষা করা হচ্ছে...')}
                          </div>
                        ) : null}
                      </div>
                      <select
                        value={role}
                        onChange={(e) => updateTabRole(tab.title, e.target.value as SheetTabRole)}
                        className="px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/15 shrink-0"
                      >
                        <option value="ignore">{t(lang, 'Skip', 'বাদ দিন')}</option>
                        {canEditSteel && (
                          <option value="steel">
                            {t(lang, 'Steel Mills (Furnace)', 'স্টিল মিল (ফার্নেস)')}
                          </option>
                        )}
                        {canEditRolling && (
                          <option value="rolling">
                            {t(lang, 'Rolling Mills (Shift)', 'রোলিং মিল (শিফট)')}
                          </option>
                        )}
                      </select>
                    </div>
                  );
                })}
              </div>

              <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
                <span className="text-[11px] text-slate-600 tabular-nums">
                  {selectedTabs.length} {t(lang, 'tab(s) selected', 'টি ট্যাব নির্বাচিত')}
                </span>
                <button
                  type="button"
                  onClick={() => void handlePreviewSelected()}
                  disabled={loadingPreview || analyzingTabs || selectedTabs.length === 0}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md cursor-pointer"
                >
                  {loadingPreview && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{t(lang, 'Preview Selected Tabs', 'নির্বাচিত ট্যাব প্রিভিউ')}</span>
                </button>
              </div>
            </div>
          )}

          {/* Step 4: Preview Results */}
          {previews && (
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-900">
                {t(lang, 'Sync Preview', 'সিঙ্ক প্রিভিউ')}
              </div>
              <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
                {previews.map((item) => (
                  <div key={item.title} className="px-4 py-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-semibold text-slate-900">{item.title}</span>
                      <span className="text-[11px] font-medium text-slate-500">
                        {item.role === 'steel'
                          ? t(lang, 'Steel Mills', 'স্টিল মিল')
                          : t(lang, 'Rolling Mills', 'রোলিং মিল')}
                      </span>
                    </div>
                    {item.error ? (
                      <div className="text-red-600">{item.error}</div>
                    ) : (
                      <div className="space-y-1">
                        <div className="text-emerald-700 tabular-nums">
                          {item.role === 'steel'
                            ? `${item.steelRows.length} ${t(lang, 'heats found', 'টি হিট পাওয়া গেছে')}`
                            : `${item.rollingShifts.length} ${t(lang, 'clean shift(s)', 'টি সঠিক শিফট')}`}
                          {item.dates.length > 0 && ` · ${item.dates.join(', ')}`}
                        </div>
                        {item.warnings.length > 0 && (
                          <div className="text-[11px] text-amber-700">
                            {item.warnings.length} {t(lang, 'row(s) skipped due to blank/shifted/duplicate data', 'টি সারি খালি/শিফটেড/ডুপ্লিকেট থাকায় বাদ দেওয়া হয়েছে')}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
          >
            {t(lang, 'Close', 'বন্ধ করুন')}
          </button>

          <button
            type="button"
            onClick={() => void handleSyncToDb()}
            disabled={
              syncing || (readySteelRows.length === 0 && readyRollingShifts.length === 0)
            }
            className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg cursor-pointer"
          >
            {syncing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>
              {syncing
                ? t(lang, 'Syncing...', 'সিঙ্ক হচ্ছে...')
                : t(
                    lang,
                    `Sync to Portal (${readySteelRows.length + readyRollingShifts.length})`,
                    `পোর্টালে সিঙ্ক করুন (${readySteelRows.length + readyRollingShifts.length})`,
                  )}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
